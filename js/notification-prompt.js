// ============================================
// NOTIFICATION PROMPT — invite à activer les notifications push
// Uniquement en PWA installée (isStandalone()), après connexion.
// ============================================

const NOTIF_PERMANENT_DISMISS_KEY = "carnetcine_notif_dismissed_forever";
const NOTIF_SESSION_DISMISS_KEY = "carnetcine_notif_dismissed_session";

function maybeShowNotificationPrompt() {
  if (!isStandalone()) return;
  if (!("Notification" in window) || !("PushManager" in window)) return;
  if (Notification.permission !== "default") return; // déjà accordé ou refusé
  if (localStorage.getItem(NOTIF_PERMANENT_DISMISS_KEY)) return;
  if (sessionStorage.getItem(NOTIF_SESSION_DISMISS_KEY)) return;
  setTimeout(showNotificationPrompt, 1200);
}

function showNotificationPrompt() {
  if (document.getElementById("notification-prompt")) return;

  const el = document.createElement("div");
  el.id = "notification-prompt";
  el.className = "install-prompt"; // même carte/animation que l'install prompt
  el.innerHTML = `
    <div class="install-prompt-card">
      <button class="install-prompt-close" aria-label="Fermer">✕</button>
      <div class="install-prompt-header">
        <span class="install-prompt-emoji">🔔</span>
        <div>
          <strong>Active les notifications</strong>
          <p>Sois prévenu dès qu'un film de ta watchlist ou un épisode sort. Modifiable à tout moment dans les réglages.</p>
        </div>
      </div>
      <button class="notif-prompt-enable">Activer les notifications</button>
      <button class="install-prompt-forever">Ne plus jamais afficher</button>
    </div>
  `;
  document.body.appendChild(el);
  if (typeof lucide !== "undefined") lucide.createIcons();
  requestAnimationFrame(() => el.classList.add("install-prompt--visible"));

  const close = (permanent) => {
    el.classList.remove("install-prompt--visible");
    setTimeout(() => el.remove(), 250);
    if (permanent) localStorage.setItem(NOTIF_PERMANENT_DISMISS_KEY, "1");
    else sessionStorage.setItem(NOTIF_SESSION_DISMISS_KEY, "1");
  };

  el.querySelector(".install-prompt-close").addEventListener("click", () => close(false));
  el.querySelector(".install-prompt-forever").addEventListener("click", () => close(true));
  el.querySelector(".notif-prompt-enable").addEventListener("click", async () => {
    close(false);
    // Implémenté au bloc 3 : demande la permission native puis s'abonne.
    if (typeof subscribeToPushNotifications === "function") {
      await subscribeToPushNotifications();
    }
  });
}

// Le navigateur attend la clé au format Uint8Array, pas la chaîne brute.
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  return Uint8Array.from([...rawData].map((c) => c.charCodeAt(0)));
}

// "1" = activé sur cet appareil, "0" = désactivé volontairement (réglage).
// Absent = abonné avant l'existence de ce drapeau : on se fie alors à la base.
const NOTIF_ENABLED_KEY = "carnetcine_push_enabled";

function createPushSubscription(registration) {
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(CONFIG.VAPID_PUBLIC_KEY),
  });
}

async function subscribeToPushNotifications() {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return; // refusé : on ne fait rien de plus

    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ||
      (await createPushSubscription(registration));

    await DB.savePushSubscription(App.session.user.id, subscription);
    localStorage.setItem(NOTIF_ENABLED_KEY, "1");
    toast("Notifications activées 🔔", "success");
  } catch (err) {
    console.error("Abonnement push impossible :", err);
    toast("Impossible d'activer les notifications pour l'instant.", "error");
  }
}

// Resynchronise l'abonnement push à l'ouverture de l'app, une fois par
// chargement : la permission est déjà accordée, donc aucune demande à l'écran.
//  - abonnement présent sur l'appareil : on le réenregistre en base (upsert,
//    sans effet s'il y est déjà) — répare un endpoint renouvelé par iOS ;
//  - abonnement disparu ou expiré : on se réabonne en silence, sauf si
//    l'utilisateur l'avait désactivé lui-même.
let pushSyncDone = false;

// À la déconnexion : cet appareil ne doit plus recevoir les notifications du
// compte qui part. On ne retire que sa ligne en base ; l'abonnement du
// navigateur est conservé, le compte suivant le réenregistre pour lui.
async function releasePushSubscription() {
  pushSyncDone = false; // sinon une reconnexion sans recharger ne réabonne pas
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription) await DB.deletePushSubscription(subscription.endpoint);
  } catch (err) {
    console.warn("Retrait de l'abonnement push impossible :", err);
  }
}

async function syncPushSubscription() {
  if (pushSyncDone) return;
  if (!isStandalone()) return;
  if (!("Notification" in window) || !("PushManager" in window)) return;
  if (Notification.permission !== "granted") return;
  pushSyncDone = true;

  try {
    const flag = localStorage.getItem(NOTIF_ENABLED_KEY);
    if (flag === "0") return; // désactivé volontairement

    const userId = App.session.user.id;
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();

    if (subscription?.expirationTime && subscription.expirationTime < Date.now()) {
      await subscription.unsubscribe();
      subscription = null;
    }

    if (!subscription) {
      // Drapeau absent (abonné avant ce patch) : la base dit s'il l'était.
      const wasEnabled = flag === "1" || (await DB.hasPushSubscription(userId));
      if (!wasEnabled) return;
      subscription = await createPushSubscription(registration);
    }

    await DB.savePushSubscription(userId, subscription);
    localStorage.setItem(NOTIF_ENABLED_KEY, "1");
  } catch (err) {
    console.error("Resynchronisation push impossible :", err);
  }
}

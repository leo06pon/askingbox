
"use client";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat(
    (4 - (base64String.length % 4)) % 4
  );

  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const rawData = window.atob(base64);

  return Uint8Array.from(
    [...rawData].map((char) => char.charCodeAt(0))
  );
}

export async function subscribeToPush() {
  if (!("serviceWorker" in navigator)) {
    throw new Error("このブラウザは通知に対応していません。");
  }

  if (!("PushManager" in window)) {
    throw new Error("このブラウザはプッシュ通知に対応していません。");
  }

  if (!("Notification" in window)) {
    throw new Error("このブラウザは通知に対応していません。");
  }

  const publicKey =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

  if (!publicKey) {
    throw new Error("VAPID公開鍵が設定されていません。");
  }

  const permission = await Notification.requestPermission();

  if (permission !== "granted") {
    throw new Error("通知が許可されませんでした。");
  }

  // Service Workerを登録し、有効になるまで待つ
  const registration =
    await navigator.serviceWorker.register("/sw.js");

  await navigator.serviceWorker.ready;

  const existingSubscription =
    await registration.pushManager.getSubscription();

  if (existingSubscription) {
    return existingSubscription.toJSON();
  }

  const subscription =
    await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey:
        urlBase64ToUint8Array(publicKey),
    });

  return subscription.toJSON();
}

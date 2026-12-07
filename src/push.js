import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";

let started = false;

export async function iniciarPush() {
  if (started || !Capacitor.isNativePlatform()) return;

  if (Capacitor.getPlatform() !== "android") return;

  started = true;

  try {
    let permission = await PushNotifications.checkPermissions();

    if (permission.receive !== "granted") {
      permission = await PushNotifications.requestPermissions();
    }

    if (permission.receive !== "granted") {
      console.log("[ÓRBITA PUSH] Permissão não concedida.");
      started = false;
      return;
    }

    await PushNotifications.addListener("registration", token => {
      console.log("[ÓRBITA PUSH] Token FCM recebido.");
      window.dispatchEvent(new CustomEvent("orbita-fcm-token", {
        detail: { token: token.value }
      }));
    });

    await PushNotifications.addListener("registrationError", error => {
      console.error("[ÓRBITA PUSH] Erro no registro:", error);
    });

    await PushNotifications.addListener("pushNotificationReceived", notification => {
      console.log("[ÓRBITA PUSH] Notificação recebida:", notification);
    });

    await PushNotifications.addListener("pushNotificationActionPerformed", action => {
      console.log("[ÓRBITA PUSH] Notificação aberta:", action);
    });

    await PushNotifications.register();

  } catch (error) {
    console.error("[ÓRBITA PUSH] Falha ao iniciar:", error);
    started = false;
  }
}
window.iniciarOrbitaPush = iniciarPush;

// Phones play in landscape. Where the browser allows it (Android Chrome,
// once the page is fullscreen) the screen is locked to landscape when the
// player starts a game. iPhone Safari can't lock the orientation, so on any
// phone held upright a "turn your phone" overlay covers the game instead;
// style.css shows it only for touch screens in portrait.

import { isTouchDevice } from "./touch.ts";

const overlay = document.createElement("div");
overlay.id = "rotate-device";
overlay.setAttribute("role", "alert");
overlay.innerHTML = `<div class="rotate-icon"></div><p>TURN YOUR PHONE SIDEWAYS TO PLAY</p>`;
document.body.append(overlay);

type LockableOrientation = ScreenOrientation & { lock?: (orientation: "landscape") => Promise<void> };

/**
 * Go fullscreen and lock to landscape, where supported. Call from a tap
 * (browsers only allow fullscreen in response to one); failures are ignored,
 * since the overlay still covers portrait.
 */
export async function lockLandscape(): Promise<void> {
  if (!isTouchDevice()) return;
  try {
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) await root.requestFullscreen({ navigationUI: "hide" });
    await (screen.orientation as LockableOrientation | undefined)?.lock?.("landscape");
  } catch {
    // not supported here (e.g. iPhone): the overlay asks the player to turn the phone
  }
}

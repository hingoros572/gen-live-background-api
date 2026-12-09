# Gen Live Engine — Gen Video Live app connection

The LiveKit engine is connected to the Gen Video Live Android app on the app repository branch `feature/livekit-integration`.

## API routes
- `POST /api/live/token` — issues a host or viewer token after Firebase ID-token verification.
- `GET /api/live/list` — lists active rooms with a currently connected host.
- `POST /api/live/end` — lets the authenticated room owner end their own room. The admin-key option remains available for controlled maintenance.

All app requests must send `Authorization: Bearer <Firebase ID token>`. The backend verifies the token with Firebase Identity Toolkit. LiveKit API credentials remain server-side and are never included in the mobile app.

## LiveKit environment variables
- `LIVEKIT_URL` — LiveKit WebSocket/server URL.
- `LIVEKIT_API_KEY` — LiveKit API key.
- `LIVEKIT_API_SECRET` — LiveKit API secret.
- `LIVE_ENGINE_ADMIN_KEY` — private admin key for controlled maintenance.
- `FIREBASE_WEB_API_KEY` — optional; the public Firebase web API key already used by the app is the fallback.

Never put LiveKit API secrets or the admin key in the mobile app or commit them to GitHub.

## Android app requirements
The app uses the LiveKit React Native native/WebRTC SDK. Expo Go and the standard Snack preview do not contain this native module. Build and install the custom Android APK from the `GenVideoLive-APK` repository's `feature/livekit-integration` branch.

The same GitHub Actions workflow now builds:
- an installable Android APK for private testing;
- an Android AAB build output for the future Play Store release.

The APK/AAB build must complete before device testing. A Play Store upload still requires the app's proper release signing key to be configured in the build environment.

## Live permissions and roles
- Host tokens can publish camera, microphone and data.
- Viewer tokens can subscribe but cannot publish.
- Viewers can only join a room while its verified host is connected.
- Only the Firebase account that created the room can end it.

The previous browser-only `live-test.html` harness is a standalone diagnostic page and does not sign in to Firebase. The secured app API now requires Firebase authentication, so use the signed-in Gen Video Live app for current host/viewer testing.

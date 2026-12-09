# Gen Live Engine (standalone test)

This is a separate LiveKit streaming engine. It is **not connected to the Gen Video Live app**.

## What is included
- Host token endpoint: `POST /api/live/token` with `role: "host"`
- Viewer token endpoint: `POST /api/live/token` with `role: "viewer"`
- Admin room-end endpoint: `POST /api/live/end`
- Browser test page: `/live-test.html`
- Host can publish camera + microphone; viewers can subscribe without publishing.

## Deploy on Vercel
1. Import this repository/branch into Vercel.
2. Add the environment variables below in Vercel Project Settings -> Environment Variables.
3. Deploy the `feature/livekit-engine` branch.
4. Open `https://YOUR-DEPLOYMENT.vercel.app/live-test.html`.
5. Enter the deployment's base URL in the API URL field.

## Required environment variables
- `LIVEKIT_URL`: LiveKit WebSocket URL, e.g. `wss://your-project.livekit.cloud`
- `LIVEKIT_API_KEY`: API key from LiveKit
- `LIVEKIT_API_SECRET`: API secret from LiveKit
- `LIVE_ENGINE_ADMIN_KEY`: a long private random value used only to end test rooms

Never put API secrets in the HTML page or mobile app. Never commit real secrets to GitHub.

## Test
1. Open the test page in two browser tabs/devices.
2. In the first, enter a room name and display name, then choose **Start as Host** and allow camera/microphone.
3. In the second, enter the exact same room name and choose **Join as Viewer**.
4. Confirm that the viewer sees and hears the host.
5. Join with additional viewer tabs/devices to test multiple viewers.
6. Use **End Room** with the admin key to close the room for everyone.

## Important security note
This first harness is for controlled testing only. The token endpoint intentionally has no app-user authentication yet, so anyone who can reach it may request a viewer or host token. Do not publish this test endpoint for public use. Before production/app integration, add Firebase ID-token verification, host ownership checks, rate limits, and stricter CORS/origin rules.

## Costs and requirements
GitHub stores the code but does not relay live video. A LiveKit Cloud project or a separately hosted LiveKit server is required. LiveKit account limits/pricing may apply. The app remains unchanged until the engine has been tested and you explicitly approve integration.

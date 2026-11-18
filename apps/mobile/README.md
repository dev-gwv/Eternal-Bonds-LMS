# Eternal Bonds: member app (React Native + Expo)

The members' app for Android and iOS. It replaces the old Capacitor scaffold.
It talks to the same API as the website (`services/api`) and parses every
response with the shared zod schemas in `packages/contracts`.

| | |
|---|---|
| Framework | Expo SDK 58, React Native 0.88, React 19.3, TypeScript 6 |
| Navigation | expo-router 58 (files in `src/app/`) |
| Data | TanStack Query 5, `@ipc/contracts` (zod 4) |
| Auth | supabase-js 2 (PKCE), session kept in the Keychain or Keystore via expo-secure-store |
| Video | expo-video (HLS + MP4), YouTube IFrame API in react-native-webview |
| Push | expo-notifications, giving an FCM token to `POST /v1/me/push-tokens` |
| App id | `club.eternalbuds.app` (Android package and iOS bundle id) |
| Deep-link scheme | `eternalbonds://` |

## What is in the app

* **Sign in**: email and password, an emailed sign-in link, password reset (it
  lands on a "Choose a new password" screen), and Google (Android only, see
  [Apple 4.8](#why-google-sign-in-is-android-only)).
* **Home** (dashboard): stats, continue learning, upcoming workshops, leaderboard.
* **Courses**, then a course, then the **lesson player**. The player handles
  `hls`, `mp4` and `youtube` playback tickets. It resumes where the member
  stopped and saves progress every 15 seconds and when they leave. Finishing
  the video marks the lesson complete, and there is also a "Mark complete"
  button. Lesson resources are listed under the video.
* **Community**: channel filter, posting, likes, comments and replies.
* **Events**: workshops (register, cancel, join), club events (RSVP) and past workshops.
* **More**, which holds Notifications, Library, Profile and Settings.
  * **Library**: files download and open in the share sheet, so the member can
    save them to Files or Drive. Links open in the in-app browser.
  * **Notifications**: tapping one opens the matching app screen.
  * **Settings**: membership state (read-only), notification preferences, a
    password, sign out, and account deletion (Apple requires deletion in the app).
* Every API call sends `Authorization: Bearer <supabase access token>` and
  `x-client: android` or `x-client: ios`. No cookies are used.

### Billing and store rules

The app sells nothing. Settings shows the member's tier, its end date and
recent paid orders, plus one plain sentence: memberships and packages are
managed on the website. There is no buy button, no price and no link to
checkout. This matches `BILLING_MODE=web_only` on the API. Course packages are
being built in another branch; once `packages/contracts` has a package schema,
show the member's packages in the same read-only card in `src/app/settings.tsx`.

---

## 1. Run it on your computer the first time

You need **Bun** (already installed for this repo) and **Node 20 or newer**.

1. Open a terminal in the repo root and install everything:
   ```powershell
   bun install
   ```
2. Create the app's environment file:
   1. Copy `apps/mobile/.env.example` to `apps/mobile/.env`.
   2. Open the root `.env`, copy the value of `VITE_SUPABASE_ANON_KEY` and paste
      it after `EXPO_PUBLIC_SUPABASE_ANON_KEY=`.
   3. Keep the other three lines as they are.

   Everything in this file is public. The anon key is meant to be shipped in
   apps, because row-level security protects the data. Never put the
   `service_role` key here.
3. Add the app's redirect URLs to Supabase. Without them, email links and
   Google sign-in cannot come back to the app.
   1. Go to <https://supabase.com/dashboard>, then open the **Eternal Bonds** project.
   2. In the left sidebar, open **Authentication**, then **URL Configuration**.
   3. Under **Redirect URLs**, click **Add URL** and add each of these, one at a time:
      * `eternalbonds://auth/callback`
      * `eternalbonds://**`
      * `exp://**` (this one is for Expo Go during development only. Remove it before you launch if you like.)
   4. Click **Save URLs**. Leave **Site URL** as it is (`https://eternal-bonds.vercel.app`).
   5. Optional check: under **Authentication**, then **Email Templates**, the
      "Magic Link" and "Reset Password" templates should use
      `{{ .ConfirmationURL }}`. That is the default, and it is what sends the
      member back to the app.
   6. Google needs no change. Google sends the member to Supabase, and
      Supabase sends them on to the app.

## 2. Run on an Android phone with Expo Go (quickest)

1. On the phone, install **Expo Go** from the Play Store. It must be the
   version that supports SDK 58, which is the current one.
2. Make sure the phone and the computer are on the same Wi-Fi network.
3. In the repo root, run:
   ```powershell
   bun run --filter @ipc/mobile start:go
   ```
4. A QR code appears in the terminal. Open Expo Go, tap **Scan QR code**, and
   scan it.
5. Sign in with a member account. Then open **Courses**, pick a course, and
   tap a lesson to play it.

Expo Go cannot do remote push, because Expo removed it from Expo Go in SDK
53, so Settings says push is unavailable. Everything else works in Expo Go.

If the phone cannot reach the computer (on office or hotel Wi-Fi, for
example), start with a tunnel instead:
```powershell
cd apps/mobile; bunx expo start --go --tunnel
```

## 3. Run on the Android emulator

1. Install **Android Studio** from <https://developer.android.com/studio>.
   Accept the defaults, which include the Android SDK and an emulator.
2. Open Android Studio. On the welcome screen, click **More Actions**, then
   **Virtual Device Manager**, then **+** (Create device).
3. Choose **Pixel 8**, then **Next**. Pick the newest system image *with Google
   Play* (download it if asked), then **Next**, then **Finish**.
4. Click ▶ next to the new device and wait for the Android home screen.
5. In the repo root, run `bun run --filter @ipc/mobile start:go`, then press
   **a** in the terminal. Expo installs Expo Go on the emulator and opens the app.

## 4. Development build with EAS (needed for push, and the same as the store app)

A development build is your own copy of the app, with our native modules,
icon and app id. Expo builds it in the cloud, so you do not need Android Studio.

1. Create a free account at <https://expo.dev/signup>.
2. In a terminal in `apps/mobile`, run:
   ```powershell
   bunx eas-cli login
   ```
   ```powershell
   bunx eas-cli init
   ```
   When it asks, choose to create a project called **eternal-bonds**. It
   prints a **project ID** (a UUID). Open `apps/mobile/app.config.ts` and paste
   it between the quotes in `const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID ?? '';`.
3. Add the public environment variables to EAS. Cloud builds do not read your
   `.env` file.
   1. Go to <https://expo.dev>, then **Projects**, then **eternal-bonds**, then
      **Environment variables** (left sidebar).
   2. Click **Add variable** three times, once per row of `apps/mobile/.env`:
      `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`,
      `EXPO_PUBLIC_WEB_URL`. Set **Visibility** to *Plain text*, and tick all
      three environments: development, preview and production.
4. Build the Android development app:
   ```powershell
   bun run --filter @ipc/mobile eas:dev:android
   ```
   The first time, answer **Yes** to "Generate a new Android Keystore?". EAS
   keeps the keystore safe for you.
5. When the build finishes (about 10 to 15 minutes), the terminal prints a
   link and a QR code. Open the link on the phone and install the APK.
6. Start the bundler with `bun run dev:mobile` and open the installed
   **Eternal Bonds** app. It connects to your computer.

To build an installable test APK that does not need your computer
(**preview**), run `bun run --filter @ipc/mobile eas:preview:android`.

## 5. Push notifications

The API and worker send through **FCM HTTP v1**. They are set to
`PUSH_PROVIDER=console` today, so nothing is sent yet.

### 5a. Firebase project and the Android app

1. Go to <https://console.firebase.google.com>, then **Create a project**.
   Name it *Eternal Bonds* and turn Analytics off. Click **Create**.
2. On the project home, click the **Android** icon (Add app).
   * **Android package name**: `club.eternalbuds.app`
   * **App nickname**: Eternal Bonds
   * Click **Register app**, then **Download google-services.json**. Skip the
     remaining SDK steps; Expo does them.
3. Give the file to EAS. Do not commit it.
   1. On <https://expo.dev>, open **eternal-bonds**, then **Environment variables**, then **Add variable**.
   2. **Name**: `GOOGLE_SERVICES_JSON`. **Type**: *File*. Upload the file.
      **Visibility**: *Secret*. Tick all three environments.
   3. For local `expo run:android`, you can also drop the file into
      `apps/mobile/google-services.json`. It is in `.gitignore`.
4. Rebuild the development app (step 4.4). On first launch, the app asks for
   notification permission and registers its token with `POST /v1/me/push-tokens`.
   You can retry from **Settings**, under **Re-register this phone for push**.

### 5b. Let the server send

1. In the Firebase console, click ⚙ (top left), then **Project settings**,
   then the **Service accounts** tab, then **Generate new private key**. A JSON
   file downloads.
2. Set these Cloudflare secrets on the API and the worker. Get the values
   from that JSON file:
   `PUSH_PROVIDER=fcm`, `FCM_PROJECT_ID` (`project_id`),
   `FCM_CLIENT_EMAIL` (`client_email`), `FCM_PRIVATE_KEY` (`private_key`).
   In the Cloudflare dashboard: **Workers & Pages**, then **eternal-bonds-api**,
   then **Settings**, then **Variables and Secrets**, then **Add**. Do the same
   for the worker.

When a notification is tapped, the app opens the screen named by its
`data.link` (a web path such as `/courses/slug`).

### 5c. Push on iOS (follow-up)

On iOS, `getDevicePushTokenAsync()` returns a raw **APNs** token, and FCM v1
does not accept APNs tokens. So iOS does not register yet. To enable it, add
`@react-native-firebase/app` and `@react-native-firebase/messaging`, get the
token with `messaging().getToken()` in `src/lib/push.ts`, and upload an APNs
key in Firebase (**Project settings**, then **Cloud Messaging**, then **Apple
app configuration**). The `GOOGLE_SERVICES_PLIST` file variable is already
wired into `app.config.ts`.

## 6. Store builds

Version numbers are managed by EAS (`appVersionSource: remote`,
`autoIncrement`). Change the user-facing version in `app.config.ts`
(`version: '1.0.0'`).

```powershell
bun run --filter @ipc/mobile eas:prod
```
This builds a signed Android **.aab** and an iOS **.ipa**. Use
`bunx eas-cli build --profile production --platform android` to build only one.

## 7. Submit to Google Play

### One-time setup
1. Create a developer account at <https://play.google.com/console/signup>.
   It costs a one-time USD 25, and identity verification can take a few days.
2. In Play Console, click **Create app**.
   * App name: *Eternal Bonds*. Default language: English (India).
   * App or game: **App**. Free or paid: **Free**.
   * Tick the declarations, then click **Create app**.
3. Work through **Dashboard**, then **Set up your app**. Each item opens a form:
   * **App access**: choose *All or some functionality is restricted*, then
     **Add instructions**. Give the reviewers a **demo member's email and
     password** (create a real member for this). Reviewers reject apps they
     cannot sign in to.
   * **Ads**: No.
   * **Content rating**: fill in the questionnaire (category *Reference,
     News, or Educational*). The answers are mostly "No".
   * **Target audience**: 18 and over.
   * **Data safety**. Collected: Name, Email, User IDs, App interactions (for
     learning progress), and Device or other IDs (the push token).
     Encrypted in transit: Yes. Users can request deletion: Yes (in the app,
     under Settings, then Delete my account). Data shared: No.
   * **Government apps / Financial features / Health**: No.
   * **Privacy policy**: `https://eternal-bonds.vercel.app/legal`
4. Under **Store presence**, open **Main store listing**: add a short
   description, a full description, the 512×512 icon
   (`assets/images/icon.png` resized), a 1024×500 feature graphic, and at
   least 2 phone screenshots.
5. Upload the first build by hand. Google requires this once.
   1. Go to **Test and release**, then **Testing**, then **Internal testing**,
      then **Create new release**.
   2. Download the `.aab` from the EAS build page and drag it in. Click
      **Next**, then **Save and publish**.
   3. On the **Testers** tab, add your testers' emails and share the opt-in link.
6. Let EAS upload future builds:
   1. In Google Cloud Console (<https://console.cloud.google.com>), select a
      project, then **IAM & Admin**, then **Service accounts**, then
      **Create service account**. Name it *eas-submit* and click **Done**.
   2. Open it, then **Keys**, then **Add key**, then **JSON**. Save the file as
      `apps/mobile/play-service-account.json`. It is in `.gitignore`.
   3. In Play Console, open **Users and permissions**, then **Invite new
      users**. Paste the service account's email, choose **App permissions**,
      then *Eternal Bonds*, and tick **Release to testing tracks**. Click
      **Invite user**.
   4. On expo.dev, open **eternal-bonds**, then **Credentials**, then
      **Android**, then **club.eternalbuds.app**, then **Google Service Account
      Key for Play Store Submissions**. Upload the JSON file.

### Every release
```powershell
bun run --filter @ipc/mobile eas:submit
```
This sends the latest production build to the **internal** track as a draft
(see `eas.json`). In Play Console, go to **Internal testing** and click
**Review release**, then **Start rollout**. When it is ready, open the release
and choose **Promote release**, then **Production**.

## 8. Submit to the App Store

1. Join the Apple Developer Program at <https://developer.apple.com/programs/enroll/>.
   It costs USD 99 a year. Enrol as an organisation if the club is a company;
   that needs a D-U-N-S number.
2. Go to <https://appstoreconnect.apple.com>, then **Apps**, then **+**, then
   **New App**.
   * Platform: iOS. Name: *Eternal Bonds*. Primary language: English (India).
   * Bundle ID: choose `club.eternalbuds.app`. If it is not listed, run
     `bunx eas-cli build -p ios --profile production` once; EAS registers it.
   * SKU: `eternal-bonds-ios`. Click **Create**.
3. Build and upload:
   ```powershell
   bunx eas-cli build --profile production --platform ios
   ```
   ```powershell
   bunx eas-cli submit --profile production --platform ios
   ```
   Sign in with your Apple ID when asked. EAS creates the certificates and the
   App Store Connect API key for you.
4. In App Store Connect, open **TestFlight**. After processing (10 to 30
   minutes), add **Internal Testing** testers.
5. Before you send it for review:
   * **App Privacy**: declare the same data as in Play's Data safety section.
     None of it is used for tracking.
   * **App Information**: Category is **Education**. Content rights: no
     third-party content.
   * **App Review Information**: tick *Sign-in required* and enter the demo
     member's email and password. In **Notes**, write: *"Memberships are sold
     only on our website. The app shows the member's existing access and has
     no purchase flow (guideline 3.1.3(b), multiplatform services). Account
     deletion: Settings → Delete my account."*
   * **Pricing and Availability**: Free.
6. Click **Add for Review**, then **Submit to App Review**.

### Why Google sign-in is Android-only
App Store guideline **4.8** requires Sign in with Apple (or a login with the
same privacy guarantees) in any app that offers a third-party login such as
Google. Until Sign in with Apple is added (with `expo-apple-authentication`
and the Apple provider in Supabase), the iOS sign-in screen offers only email
and password, and the emailed link.

---

## Scripts (run from the repo root with `bun run --filter @ipc/mobile <script>`)

| Script | What it does |
|---|---|
| `start` | Metro for a development build |
| `start:go` | Metro for Expo Go |
| `android` / `ios` | Build and run locally (`expo run:*`; needs Android Studio or Xcode) |
| `typecheck` | `tsc --noEmit` (also run by the root `bun run typecheck`) |
| `bundle:android` | Bundles the JS the way a release does; a quick "does it compile" check |
| `doctor` | `expo-doctor` |
| `eas:dev:android`, `eas:preview:android`, `eas:prod`, `eas:submit` | EAS builds and submission |

## Layout

```
src/app/              screens (expo-router: every file is a route)
  _layout.tsx         providers, fonts, auth guards (Stack.Protected), push
  (tabs)/             Home · Courses · Community · Events · More
  course/[slug].tsx   course outline
  lesson/[course]/[lesson].tsx   player (lesson = slug or id)
  post/[id].tsx       comments
  library.tsx notifications.tsx profile.tsx settings.tsx
  sign-in.tsx reset-password.tsx auth/callback.tsx
src/components/       ui kit, cards, players
src/lib/              api (contracts), supabase, secure storage, push, theme, links
```

Colours and fonts (Plus Jakarta Sans, Fraunces) come from
`apps/web/src/styles.css`. If the website's palette changes, update
`src/lib/theme.ts` too.

## Troubleshooting

* **`expo-doctor` lists duplicate copies of expo, expo-constants and similar.**
  This is expected with Bun's isolated installs. The copies are the same
  version, kept once per peer-dependency set. Metro bundles only one copy of
  each (checked with a dev export), and Expo's autolinking picks one native
  module. You can ignore it.
* **Sign-in hangs, or says "fetch failed", on some Indian ISPs.** Some
  networks block `*.supabase.co` at DNS. Try mobile data, or set the phone's
  Private DNS to `dns.google` (Settings → Network → Private DNS).
* **The email link opens the browser instead of the app.** The redirect URL is
  missing from Supabase (step 1.3), or the link was opened on a different
  phone. Links only work on the phone that asked for them.
* **Video shows "could not be loaded".** The playback ticket expired, because
  tickets are short-lived. Go back and open the lesson again.

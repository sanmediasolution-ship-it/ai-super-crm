# Publishing AI SUPER CRM to Google Play and the App Store

The app is a Capacitor shell that opens https://ai-super-crm-san-media-solution.vercel.app (change `server.url` in `capacitor.config.json` if you add a custom domain, then run `npx cap sync`). Updates to the website reach the app instantly; only native changes need a new store build.

**Before any store build:** turn off Vercel Authentication in the Vercel dashboard, otherwise the app shows a Vercel sign-in page.

## Android (built; Linux works)
1. `cd mobile && npm i && npx cap sync android`
2. `export ANDROID_HOME=<sdk> UPLOAD_KEYSTORE=<path to upload.jks> UPLOAD_PASSWORD=<password>`
3. `cd android && gradle bundleRelease` -> `app/build/outputs/bundle/release/app-release.aab`
4. Play Console -> Create app -> upload the .aab to Internal testing, then Production. Bump `versionCode` in `android/app/build.gradle` for each upload.
Keep `upload.jks` and its password safe. Never commit them.

## iOS (needs a Mac with Xcode)
1. `cd mobile && npm i && npx cap sync ios && npx cap open ios`
2. In Xcode: select the App target -> Signing & Capabilities -> your Apple Developer team. Bundle id: com.sanmediasolution.aisupercrm
3. Product -> Archive -> Distribute App -> App Store Connect.
Apple often rejects apps that only wrap a website (guideline 4.2). Add native value (push notifications via @capacitor/push-notifications, offline mode) and explain it in the review notes.

## Store listing checklist
App name, short and full description, 512x512 icon (assets/icon-only.png), at least 2 phone screenshots, privacy policy URL, support email sanmediasolution@gmail.com, content rating, data-safety form (email, phone, customer data stored on server).

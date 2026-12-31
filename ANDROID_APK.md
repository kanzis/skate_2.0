# Downloading Kanzis as an Android APK

This repository includes an automatic GitHub Actions workflow (`.github/workflows/build-apk.yml`) that builds a real installable **Kanzis.apk** and attaches it straight to your **Releases** page.

## Quick Steps
1. **Publish the web app first** (in AI Studio click **Publish**) so the live coaching backend, voice, and Google sign-in are online.
2. **Push these latest files to GitHub** (click **GitHub** in AI Studio to sync).
3. *(Optional)* If you host on a different domain, add a repository variable named `KANZIS_SERVER_URL` under **Settings → Secrets and variables → Actions → Variables** with your live HTTPS URL.
4. Open your GitHub repository → **Actions** tab and wait ~3 minutes for **Build Kanzis Android APK** to finish (you can also click **Run workflow** manually).
5. Open your repository’s **Releases** page, tap **`Kanzis.apk`** to download it on your Android phone, and open it to install.

> Note: When installing an APK outside the Play Store, Android may ask you to allow **"Install unknown apps"** for your browser or file manager.

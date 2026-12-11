# Setting up "Send to Google Drive"

Review Studio sends your writing to Google Drive in your own name, so Google needs to know about
the app first. You do this once, in the Google Cloud Console, and it takes about 15 minutes. It's
free, and you don't need a credit card.

At the end you'll have a **Client ID**, a long string ending in `.apps.googleusercontent.com`,
which you paste into Review Studio.

> The Google Cloud Console changes its menus often. These steps match Google's help pages as of
> December 2026, where the sign-in settings are under **Google Auth Platform**, with the pages
> **Overview, Branding, Audience, Clients, Data Access** and **Verification Center**. If a button
> has a slightly different name, look for the nearest match. See the sources at the end.

**Using the Mac app?** Google doesn't allow its sign-in page inside desktop apps like the Mac
version of Review Studio. There, use **Google Drive for desktop** instead: install it from
Google, then in Review Studio choose *Send to Google Drive › Save to my Google Drive folder*. You
don't need any of the steps below for that. The steps below are for the web version (in Chrome,
or added to your phone's home screen).

---

## 1. Create a Google Cloud project

1. Go to <https://console.cloud.google.com/> and sign in with the Google account whose Drive you
   want to use.
2. If this is your first visit, accept the terms of service.
3. Click the project picker at the top of the page (it may say **Select a project**), then
   **New project**.
4. Name it, for example `Review Studio`. Leave **Location** as it is ("No organization" is fine
   for a personal Gmail account). Click **Create**.
5. When it's ready, make sure the new project is selected in the project picker at the top.

## 2. Turn on the Google Drive API

1. Open <https://console.cloud.google.com/apis/library/drive.googleapis.com>, or go to the menu
   (☰) › **APIs & Services** › **Library** and search for **Google Drive API**.
2. Check that your project is selected at the top, then click **Enable**.

## 3. Set up the sign-in screen (Google Auth Platform)

1. Open <https://console.cloud.google.com/auth/overview>, or go to the menu (☰) ›
   **Google Auth Platform**. If you see **Google Auth Platform not configured yet**, click
   **Get started**.
2. **App Information**: for **App name** enter `Review Studio`. For **User support email**,
   choose your own email. Click **Next**.
3. **Audience**: choose **External**. (**Internal** only appears for Google Workspace
   organisations, and you don't need it.) Click **Next**.
4. **Contact Information**: enter your email address. Google writes to this address about the
   project. Click **Next**.
5. **Finish**: tick the box agreeing to the *Google API Services: User Data Policy*, click
   **Continue**, then **Create**.

### Add yourself as a test user

A new External app starts in **Testing** mode. While it's in Testing, only people listed as test
users can sign in. That's the right setting for a personal app, and you don't need Google's
verification for it.

1. In the Google Auth Platform menu on the left, click **Audience**.
2. Check that **Publishing status** says **Testing**. Leave it that way; don't click
   **Publish app**.
3. Under **Test users**, click **Add users**, enter your own Gmail address (plus any other account
   you want to use), and click **Save**.

### Add the Drive permission (scope)

1. In the left menu, click **Data Access**.
2. Click **Add or remove scopes**.
3. In the filter box, type `drive.file` and tick the row
   `https://www.googleapis.com/auth/drive.file` (Google Drive API: *See, edit, create, and
   delete only the specific Google Drive files you use with this app*). If it doesn't appear,
   paste the full address into **Manually add scopes** at the bottom and click **Add to table**.
4. Click **Update**, then **Save** at the bottom of the Data Access page.

`drive.file` is the only permission Review Studio asks for. Google lists it as a
**non-sensitive** scope and recommends it. It only lets the app see and change files that
Review Studio itself created (the "Review Studio" folder and everything in it). The app can't
see, read or delete anything else in your Drive.

## 4. Create the Client ID

1. In the left menu, click **Clients**, then **+ Create client**.
2. For **Application type**, choose **Web application**.
3. For **Name**, enter something like `Review Studio web`. Only you see this name.
4. Under **Authorized JavaScript origins**, click **+ Add URI** and add each address Review
   Studio runs at. This is the address in the browser's address bar, with **no** path and **no**
   slash at the end:
   - `http://localhost:5173` (the development version, from `npm run dev`)
   - `http://localhost:4173` (only if you use `npm run preview`)
   - the address of the hosted version once it has one, for example
     `https://studio.example.com` (hosted addresses must start with `https://`)

   If the app ever runs at an address that isn't listed, Google shows **Error 400:
   origin_mismatch**. Come back here and add that address. Changes can take a few minutes,
   occasionally longer, to work.
5. Leave **Authorized redirect URIs** empty. Review Studio uses Google's pop-up sign-in, which
   doesn't need one.
6. Click **Create**.
7. A box shows your **Client ID**. Copy it. You can always find it again on the **Clients**
   page. There may also be a *client secret*. Review Studio doesn't use it, so don't paste it
   anywhere.

## 5. Put the Client ID into Review Studio

Use either of these:

- **In the app:** open **Settings › Google Drive**, paste the Client ID into **Google OAuth
  client ID**, and save.
- **For whoever builds or hosts the app:** create a file named `.env.local` in the `studio`
  folder containing

  ```
  VITE_GOOGLE_CLIENT_ID=1234567890-abc123.apps.googleusercontent.com
  ```

  then restart `npm run dev` (or rebuild). A Client ID isn't a password, since it's visible to
  anyone using the web app, but there's no need to post it publicly.

The value in Settings wins over the one in `.env.local`.

## 6. What you'll see the first time you send something

1. Click **Send to Google Drive** and choose how to send. A Google pop-up window opens. If
   nothing happens, your browser blocked the pop-up: allow pop-ups for this site and click again.
2. Choose your Google account.
3. Because the app is in Testing mode and isn't verified, Google shows a warning screen,
   something like **"Google hasn't verified this app"**. That's expected for your own app.
   Click **Continue**. (If it says *access blocked* or *Error 403: access_denied* instead, the
   account isn't on the test-user list; see step 3.)
4. Google asks whether Review Studio may **See, edit, create, and delete only the specific
   Google Drive files you use with this app**. Make sure that box is ticked and click
   **Continue** (or **Allow**). Until the app is verified, Google may show the app's web address
   or project name instead of "Review Studio".
5. The pop-up closes and the upload starts. Your files appear in **My Drive › Review Studio**,
   in a new folder named after what you sent and the date and time, for example
   `yesteryear — 2026-12-11 14:30`. Sending again never overwrites an earlier send.

Review Studio keeps the Google sign-in only in memory. After about an hour, or when you reload
the page, it asks Google again. Usually that's a pop-up that opens and closes by itself, with no
questions.

### Signing out and removing access

- **Settings › Google Drive › Sign out** ends the session and tells Google to cancel the app's
  access token.
- To remove Review Studio's access completely, go to
  <https://myaccount.google.com/connections>, choose Review Studio, and remove access. Your files
  stay in Drive.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Google Drive is not set up" in Review Studio | The Client ID is missing; see step 5. |
| Error 400: origin_mismatch | Add the exact address from the address bar to **Authorized JavaScript origins** (step 4), then wait a few minutes. |
| Error 403: access_denied / "has not completed the Google verification process" | Add your account under **Audience › Test users** (step 3). |
| Nothing happens when you click Send | Allow pop-ups for the site. |
| "Drive permission not granted" | Sign in again and leave the Google Drive box ticked. |
| Sign-in isn't offered in the Mac app | Expected: use Google Drive for desktop and *Save to my Google Drive folder*. |
| A "Review Studio" folder you made yourself in Drive isn't used | Expected: the app can only see folders it created, so it makes its own. |

---

### Sources

- Google Cloud Help, *Get started with the Google Auth Platform*:
  <https://support.google.com/cloud/answer/15544987>. Covers the Get started flow (App
  Information, Audience, Contact Information, Finish), the Branding, Audience, Data Access and
  Clients pages, and adding test users under Audience › Test users.
- Google Cloud Help, *Manage OAuth Clients*: <https://support.google.com/cloud/answer/15549257>.
  Covers Clients › Create client, the rules for Authorized JavaScript origins (https required
  except for localhost, no path, explicit port) and `origin_mismatch`.
- Google Workspace, *Configure the OAuth consent screen and choose scopes*:
  <https://developers.google.com/workspace/guides/configure-oauth-consent>
- Google Drive API, *Choose Google Drive API scopes*:
  <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>. `drive.file` is
  listed as non-sensitive and recommended; the full `drive` scope is restricted.
- Google Docs API, *Choose Google Docs API scopes*: <https://developers.google.com/docs/api/auth>.
  The source of the consent-screen wording for `drive.file`.
- Google Identity Services, *Handle errors* (pop-up blocked / closed):
  <https://developers.google.com/identity/oauth2/web/guides/error>
- Google Cloud Help, *Requesting minimum scopes*: <https://support.google.com/cloud/answer/13807380>

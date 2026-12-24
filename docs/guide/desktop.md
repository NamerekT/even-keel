# The desktop app

An app for Windows that opens the page of your Even Keel in a window of its own, stays in the tray and notifies you with the browser closed. The page inside is the same one a browser shows and comes from your Even Keel, so everything in this guide holds for it. Even Keel itself is not inside the app: it runs where you installed it, on this computer or another one.

The app is not needed for anything: the page works in any browser, on a phone too.

- [Installing](#installing)
- [The first start](#the-first-start)
- [The window and the tray](#the-window-and-the-tray)
- [Notifications](#notifications)
- [Updates](#updates)
- [When Even Keel does not answer](#when-even-keel-does-not-answer)
- [Removing it](#removing-it)

## Installing

Download `Even-Keel-Setup-….exe` from the [latest release](https://github.com/NamerekT/even-keel/releases/latest) and run it. It installs for your user, without an administrator, and starts the app.

The installer is not signed, so Windows warns about it: the browser may ask whether to keep the file, and SmartScreen says "Windows protected your PC". Choose **More info**, then **Run anyway**.

There is no app for macOS and Linux yet. There, and on a phone, the page can be [installed from the browser](remote.md).

## The first start

The app asks where your Even Keel is. Type the address its page opens by in a browser: `localhost` for this computer, `box.example.com` or `192.168.1.10:4747` for another one. A link of an invitation works too.

If the app cannot open it, it says why:

- **Nothing answers**: check the address and that Even Keel runs there.
- **It is not Even Keel**: another program answers at that address.
- **It does not answer by this name**: in a browser where the page opens, add the name in **Settings → Sign-in and devices → Other names of the page**.
- **The certificate is not trusted**: this computer does not know who issued the HTTPS certificate of that address.
- **A sign-in of another site comes first**: if this is how you reach Even Keel, press **Open anyway**.

Then you sign in as [on any new device](remote.md#signing-in-on-a-new-device). In **Sign-in and devices** the app is listed as "Even Keel app on Windows", and you can sign it out there.

To change the address later, press the sail in the window's top left corner and choose **Hub address…**.

## The window and the tray

Closing the window leaves the app in the tray, where it goes on notifying. A click on the icon brings the window back, and so does starting the app again. To close it for good, choose **Quit** in the menu of the icon or of the sail.

If Even Keel itself runs on this computer, it has [an icon of its own](service.md#windows-a-start-at-sign-in) in the tray: the whole badge with a coloured dot. The app's icon is the sail alone. They are apart: quitting the app does not stop Even Keel.

Links to other sites open in your usual browser. A link of the page that opens a new tab in a browser opens a second window of the app.

## Notifications

Turn them on once, in the app: **Settings → Notifications**, the channel **Browser and phone**, the switch **This app**. What you are notified about, the quiet hours and the text are the settings of the channel, the same for every device.

- They come while the app runs, in the tray too. What came while it was closed, it shows at its next start, up to a day later, unless Even Keel was restarted in between.
- With the app's window in front there is no notification: the page itself says the same.
- The buttons answer without opening the window, a click on the notification opens its page.

Unlike a browser, the app does not need HTTPS for this.

## Updates

The app updates from the releases on GitHub. It downloads a new version by itself and then shows **Restart to update** in the top strip; it never restarts without your press. If you quit the app before that, the update is installed then. **Check for updates** is in the menu of the sail.

The app has a version of its own. Updating [Even Keel itself](updating.md) changes the page in the app at once and needs no new app.

## When Even Keel does not answer

The app says so, names the address and tries again every few seconds; the page opens as soon as there is an answer. **Try again** asks at once, **Another address** lets you type a different one.

## Removing it

Uninstall "Even Keel" in the Windows settings, **Apps → Installed apps**. A page you had installed from Chrome or Edge is a separate entry of the same name.

Your sign-in and the app's settings stay in `%APPDATA%\Even Keel`. Delete the folder if you want them gone, and sign the device out in **Sign-in and devices**.

# The desktop app

An app for Windows that opens the page of your Even Keel in a window of its own, stays in the tray and notifies you with the browser closed. The page inside is the same one a browser shows and comes from your Even Keel, so everything in this guide holds for it. Even Keel itself is not inside the app: it runs on its own, on this computer or another one. If you have none yet, the app can [set it up on this computer](#setting-even-keel-up-on-this-computer), in [Docker](#setting-it-up-in-docker) too.

The app is not needed for anything: the page works in any browser, on a phone too.

- [Installing](#installing)
- [The first start](#the-first-start)
- [Setting Even Keel up on this computer](#setting-even-keel-up-on-this-computer)
- [Setting it up in Docker](#setting-it-up-in-docker)
- [The window and the tray](#the-window-and-the-tray)
- [Sites beside the chat](#sites-beside-the-chat)
- [The session's tabs in the app](#the-sessions-tabs-in-the-app)
- [Notifications](#notifications)
- [Updates](#updates)
- [When Even Keel does not answer](#when-even-keel-does-not-answer)
- [Removing it](#removing-it)

## Installing

Download `Even-Keel-Setup-….exe` from the [latest release](https://github.com/NamerekT/even-keel/releases/latest) and run it. It installs for your user, without an administrator, and starts the app.

The installer is not signed, so Windows warns about it: the browser may ask whether to keep the file, and SmartScreen says "Windows protected your PC". Choose **More info**, then **Run anyway**.

There is no app for macOS and Linux yet. There, and on a phone, the page can be [installed from the browser](remote.md).

## The first start

The app first looks for the Even Keels this computer knows of: the one installed here, those in Docker here, and the one this computer is a [machine](hub-machine.md) of. It looks only at this computer, not at your network, and picks nothing for you.

**If it finds any**, it lists them. Each row has the address and where it comes from; rest the pointer on it to read where it runs. Press yours.

- **Stopped**: it is in Docker and does not run. Press it, and the app starts it with its machines, waits and opens it. If it does not start, the reason is under the list.
- **Starting…**: its Docker container has just come up. The mark goes by itself once it answers, within a minute and a half; press the row, and it opens then.
- **Does not answer**: it is known but silent. Start it where it runs, then press the row.
- **Docker is not running**: the app cannot see an Even Keel in it. Press **Start Docker**, and the app searches again by itself.
- **Search again** looks once more, for one you have started meanwhile.

**If it finds none**, or yours is not there:

- **Set up a new one**: [on this computer](#setting-even-keel-up-on-this-computer) or [in Docker](#setting-it-up-in-docker). If you do not use Docker, take the first.
- **Enter an address**: for an Even Keel on another computer or a server. Type the address its page opens by in a browser, such as `box.example.com` or `192.168.1.10:4747`. A link of an invitation works too.

If the app cannot open an address, it says why:

- **Nothing answers**: check the address and that Even Keel runs there.
- **It is not Even Keel**: another program answers at that address.
- **It does not answer by this name**: in a browser where the page opens, add the name in **Settings → Sign-in and devices → Other names of the page**.
- **The certificate is not trusted**: this computer does not know who issued the HTTPS certificate of that address.
- **A sign-in of another site comes first**: if this is how you reach Even Keel, press **Open anyway**.

Then you sign in as [on any new device](remote.md#signing-in-on-a-new-device). In **Sign-in and devices** the app is listed as "Even Keel app on Windows", and you can sign it out there.

A passkey you saved in a browser may not show up in the app. Then sign in by an invitation: press **Invite a device** where you are signed in, copy the link and paste it into **Hub address…**, described below.

To change the address later, press the sail in the window's top left corner and choose **Hub address…**. The app searches again and marks the one it is on **open now**; **Cancel** goes back to it.

## Setting Even Keel up on this computer

Press **Set up a new one**, then **On this computer**. No terminal and no administrator account are needed, only a connection to the internet, and it takes a few minutes. The app shows the steps:

1. **Node.js**, the free program Even Keel runs on. If this computer has version 24 or newer, the step is skipped. Otherwise the app offers to install it, and Windows asks for your permission. If you do not see the question, it is waiting in the taskbar: press the blinking button there. The installer can stand still for several minutes: wait it out.
2. **Even Keel** is downloaded.
3. **It starts**, now and every time you sign in to Windows.
4. **Its page opens** in the app, and [the setup](setup.md#the-first-start) goes on there.

- **An older Node.js** is replaced by the new one, and only after you agree. If another program needs the old version, check that program first.
- **If the app cannot install Node.js itself**, it gives a link to nodejs.org. Install it from there, come back and press **Check again**.
- **If a step fails**, the app says why. **What the command printed** has the details, and **Try again** goes on from the same step.
- **If Even Keel is here already**, the app installs nothing and offers to open it.
- **If this computer is a [machine](hub-machine.md) of another Even Keel**, it stays one: **On this computer** is grey and names that Even Keel, and the search has it in its list.
- **If another program uses port 4747**, close it and press **Check again**.

Even Keel then runs apart from the app: it goes on working with the app closed or removed. To remove it as well, see [Uninstall](uninstall.md).

## Setting it up in Docker

In Docker Even Keel lives apart from this computer's own programs and folders. Docker has to be here already: install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it, then press **Set up a new one** and **In Docker**.

First you choose:

- **The hub alone**: it has the page and does the tasks itself. Enough to begin with.
- **The hub and machines**: for several tasks of one project at the same time. One folder does one task of a project at a time, and each [machine](hub-machine.md) is one more folder. You pick from one to five.
- **Folder for its files**: where the Compose files go. Later you can run `docker compose` there yourself.

**Set up** downloads Even Keel, writes the files, starts it and connects the machines, with no code to compare. Then **Open Even Keel** opens its page, already signed in.

- **The owner key** is in the file `.env` of that folder, in the line `EVEN_KEEL_TOKEN`. Another browser or a phone asks for it. Whoever has the key opens the page, so keep the file private.
- **If Docker is not running**, or does not let your user in, the app says so. Put it right and press **Check again**.
- **If another program uses port 4747 or 4749**, the app takes another one and tells you which.
- **If the folder has Docker files already**, the app changes none of them. If they are an Even Keel's, **Start it** starts it as it is and connects the machines that are not connected yet. Otherwise choose another folder.
- **If a step fails**, **Try again** goes on from the same step.

Closing or removing the app does not stop Even Keel. After a restart of the computer it comes back together with Docker, so let Docker Desktop start when you sign in. Your repositories, the agents' programs and the updates work as on the page [Installing with Docker](docker.md#data-accounts-and-repositories).

## The window and the tray

Closing the window leaves the app in the tray, where it goes on notifying. A click on the icon brings the window back, and so does starting the app again. To close it for good, choose **Quit** in the menu of the icon or of the sail.

If Even Keel itself runs on this computer, it has [an icon of its own](service.md#windows-a-start-at-sign-in) in the tray: the whole badge with a coloured dot. The app's icon is the sail alone. They are apart: quitting the app does not stop Even Keel.

Links to other sites open in your usual browser. A link of the page that opens a new tab in a browser opens a second window of the app.

## Sites beside the chat

In a browser the [tab beside the chat](browser-tab.md) shows a picture of a page that runs on the session's machine. In the app the tabs you open yourself with **+** are different: the site runs right here, on your computer, as in any browser. Its lists, calendars, downloads and the right button are the usual ones. Only `localhost` in its address is the computer the session runs on, as it is for the session.

- **The session of this chat shares these tabs with you**: it sees them and can work in them, with your sign-ins. Sign in to a site, then ask the session to find or download something there. Sessions of other chats do not get the tab. What the session has to ask you about on a site, [it asks here too](browser-tab.md).
- **Until the session first works in your tab**, the site sees an ordinary browser window, so signing in there brings no extra captcha. Then tell the session to look: it joins the page as it stands, without loading it again.
- **To show it a place**, press **Element** or **Area** (Alt+E, Alt+A) and write a remark: the picture and the words go to the session with your message.
- **A site that you want to keep to yourself** is better opened in your usual browser.
- **Sign-ins** are kept for each project apart and stay after the app is closed. A site you signed in to in one tab is signed in in all the tabs of the project here, those the sessions open too. [**Site data…**](browser-tab.md#site-data) in the **⋯** menu over the site clears one of them or all, which signs you out there. **Clear all**, with no site locked, also forgets what you let the project's sites use.
- **Passkeys** work by the site's own button: press it, and Windows asks you to confirm. A sign-in page may also open that window by itself, and then a press on its button before the window shows can fail the sign-in. If that gets in your way, turn on **Block the passkey pop-up window** in **Settings → Sessions** (only the app shows it, kept on this computer) and load the page again: only the button opens the window then. **Browser settings…** in the tab's ⋯ menu leads there.
- **Keys** go to the site while you work in it, but for Alt+E and Alt+A. Shift+Escape brings the keyboard back to Even Keel.
- **Tabs stay open** while you look at another tab or another chat. After the app starts again a tab opens anew at its last address.

When a site wants the camera, the microphone or your location, the app asks you: **Allow** or **Deny**. It keeps the answer for this site in this project and does not ask again.

To change the answer, press the right button on the page and point at **Access to the camera**, **the microphone** or **your location**: choose **Allow**, **Deny** or **Ask next time**. The site gets the new answer when it asks again. A camera or a microphone that is on already stays on until you reload the page. If a site shows a menu of its own there, try another place on it; **Clear all** in [**Site data…**](browser-tab.md#site-data) with no site locked forgets all the answers too, but with the sign-ins of the whole project.

A site there cannot show notifications or share your screen. If you need that, or a site says the camera is blocked without asking you, press **Open in your browser** in the **⋯** menu over the site.

## The session's tabs in the app

A tab the session opens can stand in the app too, so that you and the session work in one real page. The session may run on another computer: `localhost` in the tab is still that computer, so you see the site it works on.

- **A new tab opens in the app by itself** if your last message in the session's chat was written in the app, however long ago, or while you are at it: the chat is open, the app's window is in front, and you touched the mouse or the keyboard in the last two minutes. Otherwise, and while the computer is locked or asleep, it opens on the session's machine, as in a browser. You can also tell the session where to open a page.
- **Open again** and a page's **Show the tab** card, pressed in the app, bring the tab into the app.
- **Open here** over a tab that runs on the session's machine moves it into the app. The page loads anew, so what was typed on it is lost; your sign-in to that site comes along. A few sites ask to sign in again.
- **You take the page over** with a click, a key or a scroll and give it back by doing nothing for a few seconds, [as in a browser](browser-tab.md#taking-the-page-over).
- **A sign-in or a captcha** is yours to pass: the session [leaves the tab to you](browser-tab.md#signing-in-for-the-session) and waits for your word in the chat.
- **A file the session downloaded** goes to the session and stands under the download button beside the address; press it to put a copy in your [downloads folder](#downloads). A file you download yourself is saved there at once, and the session does not get it.
- **From a browser or a phone** you see such a tab live and can work in it, as in any tab of the session. While it is not in sight in the app, its page takes the size of your phone. A file you choose there comes from the phone. Other people of the project do not see your tab: it has your sign-ins. They only read that it stands in the app, and so do you while the app is an older version.
- **If you quit the app**, or the computer falls asleep, the session is told that the tab is gone and opens the page on its own machine.

## Downloads

What you download in the app, from its tabs or from Even Keel's own page, goes straight into one folder under its own name, with no Windows window. A name that is taken gets a number, and nothing is written over.

- **The folder** is the system's **Downloads**. At your first download the app asks once, in the list of downloads or in a notice: keep it, or choose another. Closing the question keeps **Downloads**. You change the folder later in **Settings → Sessions → Downloads folder**, which only the app shows. It is kept on this computer.
- **A file you downloaded in a tab** stands under the download button; press it to show it in its folder.
- **Drag that file** out of the list with the mouse: onto the chat, the panel, a site's upload field in a tab, a folder or another program. A folder gets a copy; the file stays where it was.
- **If the folder is gone** (a drive unplugged, a folder deleted), the file goes to the system's **Downloads** and the app says so.
- **Save image** in the right-button menu still asks where to put the picture.
- **From a browser or a phone** a press on a file saves it to that device, as before.

## Notifications

Turn them on once, in the app: **Settings → Notifications**, the channel **Browser and phone**, the switch **This app**. What you are notified about, the quiet hours and the text are the settings of the channel, the same for every device.

- They come while the app runs, in the tray too. What came while it was closed, it shows at its next start, up to a day later, unless Even Keel was restarted in between.
- With the app's window in front there is no notification: the page itself says the same.
- The buttons answer without opening the window, a click on the notification opens its page.

Unlike a browser, the app does not need HTTPS for this.

## Updates

The app updates from the releases on GitHub. It downloads a new version by itself and then shows **Restart to update** in the top strip; it never restarts without your press. The cross beside the button puts this version off: the strip does not offer it again. The update is then installed when you quit the app, or by **Restart to update** in the menu of the sail. **Check for updates** is in the menu of the sail.

The app has a version of its own. Updating [Even Keel itself](updating.md) changes the page in the app at once and needs no new app.

## When Even Keel does not answer

The app says so, names the address and tries again every few seconds; the page opens as soon as there is an answer. **Try again** asks at once, **Another address** opens [the search](#the-first-start), where you choose another Even Keel or type an address. One stopped in Docker is started there by a press.

## Removing it

Uninstall "Even Keel" in the Windows settings, **Apps → Installed apps**. A page you had installed from Chrome or Edge is a separate entry of the same name.

Your sign-in and the app's settings stay in `%APPDATA%\Even Keel`. Delete the folder if you want them gone, and sign the device out in **Sign-in and devices**.

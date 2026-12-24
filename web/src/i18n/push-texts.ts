import { DESKTOP_APP } from '../../../src/access/device-name.js'
import { localized } from './index.js'
import { plural } from './plural.js'

/** The "Browser and phone" channel (Web Push, BTN-2033): its tile, card and "Devices" dialog. */
export const pushTexts = localized((language) =>
  language === 'ru'
    ? {
        title: 'Браузер и телефон',
        hint: 'Пуш в браузер на ПК и телефоне; каждое устройство включается со своей страницы.',
        create: 'Канал один на все устройства: каждое включается на своём, со страницы Even Keel в нём.',
        createHere: 'Включить в этом браузере',
        createHereApp: 'Включить в этом приложении',
        createOnly: 'Создать канал',
        devices: (count: number) => `${count} ${plural('ru', count, { one: 'устройство', few: 'устройства', many: 'устройств', other: 'устройства' })}`,
        noDevices: 'нет устройств',
        devicesTitle: (channel: string) => `${channel}: устройства`,
        thisBrowser: 'Этот браузер',
        thisApp: 'Это приложение',
        device: 'Устройство',
        on: (browser: string, system: string) => `${browser === DESKTOP_APP ? 'приложение Even Keel' : browser} на ${system}`,
        homeScreen: 'приложение на экране «Домой», без кнопок в уведомлении',
        turnOff: 'Выключить здесь',
        remove: 'Убрать',
        addDevice: 'Добавить устройство — открыть страницу на нём и включить там. Нужен HTTPS; на iPhone — из приложения на экране «Домой».',
        reason: {
          insecure: 'нужен HTTPS',
          iosBrowser: 'только из приложения «Домой»',
          unsupported: 'браузер не умеет',
          blocked: 'запрещено в браузере',
        },
        reasonTip: {
          insecure: 'Браузер даёт пуши только странице по HTTPS или localhost. Открой Even Keel по HTTPS-адресу, например через Tailscale, и включи там.',
          iosBrowser: 'На iPhone и iPad пуши приходят только приложению с экрана «Домой»: в Safari «Поделиться» → «На экран «Домой»», открыть оттуда и включить.',
          unsupported: 'Этот браузер не принимает пуши. Включи канал в Chrome, Edge, Firefox или Safari.',
          blocked: 'Уведомления этой страницы запрещены в настройках браузера: разреши их там и включи снова.',
        },
        notAllowed: 'Браузер не дал разрешения на уведомления.',
        browserFailed: (message: string) => `Браузер не подписался на уведомления: ${message}`,
      }
    : {
        title: 'Browser and phone',
        hint: 'Pushes to a browser on a PC or a phone; each device is turned on from its own page.',
        create: 'One channel for every device: each is turned on on itself, from the Even Keel page in it.',
        createHere: 'Turn on in this browser',
        createHereApp: 'Turn on in this app',
        createOnly: 'Create the channel',
        devices: (count: number) => `${count} ${plural('en', count, { one: 'device', other: 'devices' })}`,
        noDevices: 'no devices',
        devicesTitle: (channel: string) => `${channel}: devices`,
        thisBrowser: 'This browser',
        thisApp: 'This app',
        device: 'Device',
        on: (browser: string, system: string) => `${browser} on ${system}`,
        homeScreen: 'the Home Screen app, no buttons in a notification',
        turnOff: 'Turn off here',
        remove: 'Remove',
        addDevice: 'To add a device, open the page on it and turn it on there. HTTPS is needed; on an iPhone, from the Home Screen app.',
        reason: {
          insecure: 'HTTPS needed',
          iosBrowser: 'only from the Home Screen app',
          unsupported: 'the browser cannot',
          blocked: 'blocked in the browser',
        },
        reasonTip: {
          insecure: 'A browser gives pushes only to a page on HTTPS or localhost. Open Even Keel by an HTTPS address, for example through Tailscale, and turn it on there.',
          iosBrowser: 'On an iPhone or iPad pushes come only to the Home Screen app: in Safari, Share → Add to Home Screen, open it from there and turn it on.',
          unsupported: 'This browser takes no pushes. Turn the channel on in Chrome, Edge, Firefox or Safari.',
          blocked: 'Notifications of this page are blocked in the browser’s settings: allow them there and turn it on again.',
        },
        notAllowed: 'The browser did not allow notifications.',
        browserFailed: (message: string) => `The browser did not subscribe to notifications: ${message}`,
      },
)

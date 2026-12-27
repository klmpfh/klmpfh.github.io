'use strict';

/* =============================================================================
 * Service Worker für /projektzeit/
 * -----------------------------------------------------------------------------
 * 1. Offline: wie in /sport/ – die Seite network-first, CSS/JS/Icons
 *    cache-first. Bei jeder inhaltlichen Änderung an index.html, style.css oder
 *    js/*.js ASSET_VERSION erhöhen und dieselbe Zahl in index.html bei allen
 *    "?v=..."-Verweisen eintragen (Begründung siehe sport/sw.js).
 *
 * 2. Benachrichtigung „Uhr läuft“: Die Seite zeigt sie über
 *    registration.showNotification() an (Tag NOTIFY_TAG). Die Knöpfe darin
 *    (Pause / Weiter / Stopp) landen hier. Der Service Worker kommt nicht an
 *    den localStorage der Seite – er legt den Befehl mit Uhrzeit deshalb in
 *    IndexedDB ab (Datenbank "projektzeit", Store "befehle"). Die Seite holt
 *    die Befehle beim nächsten Öffnen bzw. sofort per postMessage ab und
 *    wendet sie mit der gespeicherten Uhrzeit an – eine Pause beginnt also
 *    wirklich dann, wenn der Knopf gedrückt wurde, auch wenn die Seite zu
 *    war. Die Benachrichtigung selbst passt der Service Worker gleich an
 *    (aus notification.data), damit man sieht, dass der Knopf gewirkt hat.
 * ========================================================================== */
var ASSET_VERSION = '11';
var CACHE_VERSION = 'projektzeit-v' + ASSET_VERSION;
var V = '?v=' + ASSET_VERSION;
var NOTIFY_TAG = 'projektzeit-uhr';

var APP_SHELL = [
    './',
    './index.html',
    './manifest.webmanifest',
    './style.css' + V,
    './js/store.js' + V,
    './js/app.js' + V,
    '../assets/css/reset.css',
    '../assets/css/theme.css',
    '../assets/js/nav.js' + V,
    '../assets/img/favicon.svg',
    './icons/icon-180.png',
    './icons/icon-192.png',
    './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            .then(function (cache) { return cache.addAll(APP_SHELL.map(function (url) { return new Request(url, { cache: 'reload' }); })); })
            .then(function () { return self.skipWaiting(); })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys()
            .then(function (keys) {
                return Promise.all(keys
                    .filter(function (key) { return key.indexOf('projektzeit-') === 0 && key !== CACHE_VERSION; })
                    .map(function (key) { return caches.delete(key); }));
            })
            .then(function () { return self.clients.claim(); })
    );
});

self.addEventListener('fetch', function (event) {
    if (event.request.method !== 'GET') return;

    if (event.request.mode === 'navigate') {
        // ignoreSearch: Der Homescreen startet mit "./?start&quelle=app" –
        // offline soll auch das die gecachte Seite liefern.
        event.respondWith(
            fetch(event.request).catch(function () {
                return caches.match(event.request, { ignoreSearch: true }).then(function (cached) {
                    return cached || caches.match('./index.html');
                });
            })
        );
        return;
    }

    // Nur im eigenen Cache suchen: caches.match() ohne cacheName durchsucht
    // auch die der anderen Apps (gleiche Domain) und lieferte sonst deren
    // womöglich veraltete nav.js. "no-cache" fragt beim Auffrischen wirklich
    // beim Server nach statt im HTTP-Cache des Browsers.
    event.respondWith(
        caches.match(event.request, { cacheName: CACHE_VERSION }).then(function (cached) {
            var networkFetch = fetch(event.request, { cache: 'no-cache' }).then(function (response) {
                if (response && response.ok) {
                    var copy = response.clone();
                    caches.open(CACHE_VERSION).then(function (cache) { cache.put(event.request, copy); });
                }
                return response;
            }).catch(function () { return cached; });
            return cached || networkFetch;
        })
    );
});

/* ---------- Befehle aus der Benachrichtigung ---------- */

function openDb() {
    return new Promise(function (resolve, reject) {
        var req = indexedDB.open('projektzeit', 1);
        req.onupgradeneeded = function () {
            if (!req.result.objectStoreNames.contains('befehle')) {
                req.result.createObjectStore('befehle', { autoIncrement: true });
            }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
    });
}

function queueCommand(action, at) {
    return openDb().then(function (db) {
        return new Promise(function (resolve, reject) {
            var tx = db.transaction('befehle', 'readwrite');
            tx.objectStore('befehle').add({ action: action, at: at });
            tx.oncomplete = function () { db.close(); resolve(); };
            tx.onerror = function () { db.close(); reject(tx.error); };
        });
    });
}

function pad(n) { return (n < 10 ? '0' : '') + n; }
function hm(ms) { var d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function dur(ms) {
    var min = Math.max(0, Math.floor(ms / 60000));
    return Math.floor(min / 60) + ':' + pad(min % 60);
}

/** Baut die Benachrichtigung aus data neu auf – dieselbe Logik wie
 *  PZ.notificationContent() in js/store.js (dort für die Seite). */
function showFromData(data) {
    var who = data.label || 'Projektzeit';
    var title, body, actions;
    if (data.pausedSince) {
        title = '⏸ Pause – ' + who;
        body = 'Pause seit ' + hm(data.pausedSince) + ' · bisher ' + dur(data.netBeforePause) + ' h' + (data.ort ? ' · ' + data.ort : '');
        actions = [{ action: 'resume', title: '▶ Weiter' }, { action: 'stop', title: '■ Stopp' }];
    } else {
        title = '⏱ Läuft – ' + who;
        body = 'Seit ' + hm(data.start) + (data.ort ? ' · ' + data.ort : '') + ' – tippen zum Öffnen';
        actions = [{ action: 'pause', title: '⏸ Pause' }, { action: 'stop', title: '■ Stopp' }];
    }
    return self.registration.showNotification(title, {
        tag: NOTIFY_TAG,
        body: body,
        icon: 'icons/icon-192.png',
        badge: 'icons/icon-192.png',
        requireInteraction: true,
        silent: true,
        renotify: false,
        timestamp: data.start,
        actions: actions,
        data: data
    });
}

function tellClients() {
    return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        list.forEach(function (client) { client.postMessage({ type: 'projektzeit-befehl' }); });
        return list;
    });
}

self.addEventListener('notificationclick', function (event) {
    var notification = event.notification;
    var data = notification.data || {};
    var action = event.action;
    var now = Date.now();

    if (action === 'pause' || action === 'resume' || action === 'stop') {
        notification.close();
        var next = Promise.resolve();
        if (action === 'pause' && data.start) {
            data.netBeforePause = (data.netBefore || 0) + (now - (data.runningSince || data.start));
            data.pausedSince = now;
            next = showFromData(data);
        } else if (action === 'resume' && data.start) {
            data.netBefore = data.netBeforePause || data.netBefore || 0;
            data.runningSince = now;
            data.pausedSince = null;
            next = showFromData(data);
        }
        event.waitUntil(queueCommand(action, now).then(function () { return next; }).then(tellClients));
        return;
    }

    // Tipp auf die Benachrichtigung selbst: offenes Fenster nach vorne holen,
    // sonst die Seite öffnen. Die Benachrichtigung bleibt stehen.
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
            for (var i = 0; i < list.length; i++) {
                if ('focus' in list[i]) return list[i].focus();
            }
            return self.clients.openWindow('./');
        })
    );
});
